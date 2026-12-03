/**
 * @license
 * Copyright 2026 AionUi (aionui.com)
 * SPDX-License-Identifier: Apache-2.0
 *
 * 统一滚动 hook：贴底跟随 + 上翻时不打扰 + 滚动按钮状态。
 *
 * jsdom 没有布局（`scrollHeight`/`clientHeight` 恒为 0，`scrollTop` 也不动），
 * 所以测试里把这几个属性「造」出来，才能观察滚动行为。
 */
import { act, renderHook } from '@testing-library/react';
import { describe, expect, it } from 'vitest';

import { useAutoScroll } from '../hooks/useAutoScroll';

/** 造一个带布局数据的滚动容器，并能观察 `scrollTo` 的调用。 */
const createScroller = () => {
  const element = document.createElement('div');
  let scrollTop = 0;
  let scrollHeight = 1000;

  Object.defineProperty(element, 'scrollHeight', {
    get: () => scrollHeight,
    configurable: true,
  });
  Object.defineProperty(element, 'clientHeight', { value: 400, configurable: true });
  Object.defineProperty(element, 'scrollTop', {
    get: () => scrollTop,
    set: (value: number) => {
      scrollTop = value;
    },
    configurable: true,
  });

  const scrollToCalls: number[] = [];
  element.scrollTo = ((arg: { top: number }) => {
    scrollToCalls.push(arg.top);
    scrollTop = arg.top;
  }) as unknown as typeof element.scrollTo;

  return {
    element,
    scrollToCalls,
    /** 内容变高 —— 用来触发「该跟着滚了」。 */
    grow: (px: number) => {
      scrollHeight += px;
    },
  };
};

/** 等一帧（滚动走的是 requestAnimationFrame）。 */
const flushFrame = async () => {
  await act(async () => {
    await new Promise((resolve) => setTimeout(resolve, 50));
  });
};

describe('useAutoScroll', () => {
  it('returns the scroll handlers and the scroll-button state', () => {
    const messages = [{ id: 'a', position: 'left' }];
    const { result } = renderHook(() => useAutoScroll({ messages, itemCount: 1 }));
    expect(typeof result.current.handleScroll).toBe('function');
    expect(typeof result.current.scrollToBottom).toBe('function');
    expect(result.current.showScrollButton).toBe(false);
  });

  it('shows the scroll button when the user scrolled away from the bottom', () => {
    const messages = [{ id: 'a', position: 'left' }];
    const { result } = renderHook(() => useAutoScroll({ messages, itemCount: 1 }));

    // 模拟滚到顶部：离底部还有 600px
    const element = document.createElement('div');
    Object.defineProperty(element, 'scrollTop', { value: 0, writable: true });
    Object.defineProperty(element, 'scrollHeight', { value: 1000, writable: true });
    Object.defineProperty(element, 'clientHeight', { value: 400, writable: true });

    act(() => {
      result.current.handleScroll({ currentTarget: element } as never);
    });

    expect(result.current.showScrollButton).toBe(true);
  });

  it('follows the bottom when the content grows', async () => {
    const messages = [{ id: 'a', position: 'left' }];
    const { result } = renderHook(() => useAutoScroll({ messages, itemCount: 1 }));

    const scroller = createScroller();
    const content = document.createElement('div');
    act(() => {
      result.current.handleScrollerRef(scroller.element);
      result.current.handleContentRef(content);
    });

    // 首次挂载会滚到底
    await flushFrame();
    expect(scroller.scrollToCalls.length).toBeGreaterThan(0);

    const callsBefore = scroller.scrollToCalls.length;
    // 内容长高 —— 打字机逐字冒出来就是这个效果
    scroller.grow(200);
    content.appendChild(document.createElement('div'));
    await flushFrame();

    expect(scroller.scrollToCalls.length).toBe(callsBefore + 1);
    // 滚到新的底部（scrollHeight 1200 - clientHeight 400）
    expect(scroller.scrollToCalls[scroller.scrollToCalls.length - 1]).toBe(800);
  });

  it('does not drag the view back when the user scrolled up', async () => {
    const messages = [{ id: 'a', position: 'left' }];
    const { result } = renderHook(() => useAutoScroll({ messages, itemCount: 1 }));

    const scroller = createScroller();
    const content = document.createElement('div');
    act(() => {
      result.current.handleScrollerRef(scroller.element);
      result.current.handleContentRef(content);
    });
    await flushFrame();

    // 用户往上翻 —— 先有滚轮输入，再有 scroll 事件（浏览器的真实顺序）
    scroller.element.scrollTop = 100;
    act(() => {
      result.current.handleWheel({ deltaY: -120, deltaX: 0 } as never);
      result.current.handleScroll({ currentTarget: scroller.element } as never);
    });
    expect(result.current.showScrollButton).toBe(true);

    // 之后内容又长高了 —— 不该把用户拽回底部
    const callsBefore = scroller.scrollToCalls.length;
    scroller.grow(200);
    content.appendChild(document.createElement('div'));
    await flushFrame();

    expect(scroller.scrollToCalls.length).toBe(callsBefore);
    expect(scroller.element.scrollTop).toBe(100);
  });
});
