/**
 * @license
 * Copyright 2026 AionUi (aionui.com)
 * SPDX-License-Identifier: Apache-2.0
 *
 * 自动滚动 hook。
 *
 * jsdom 没有布局（`scrollHeight`/`clientHeight` 恒为 0，`scrollTop` 也不动），
 * 所以测试里把这几个属性「造」出来，才能观察滚动行为。
 */
import { act, fireEvent, render, screen } from '@testing-library/react';
import React from 'react';
import { describe, expect, it } from 'vitest';

const { isAtBottom, useAutoScrollToBottom } = await import('../useAutoScrollToBottom');

/** 造一个带布局数据的滚动容器（`grow` 用来模拟内容变高）。 */
const createScrollContainer = (): HTMLDivElement & { grow: (px: number) => void } => {
  const el = document.createElement('div');
  let scrollTop = 0;
  let scrollHeight = 1000;
  Object.defineProperty(el, 'scrollHeight', {
    get: () => scrollHeight,
    configurable: true,
  });
  Object.defineProperty(el, 'clientHeight', { value: 200, configurable: true });
  Object.defineProperty(el, 'scrollTop', {
    get: () => scrollTop,
    set: (value: number) => {
      // 浏览器会把 scrollTop 夹到最大值（scrollHeight - clientHeight）
      scrollTop = Math.min(value, scrollHeight - 200);
    },
    configurable: true,
  });
  return Object.assign(el, {
    grow: (px: number) => {
      scrollHeight += px;
    },
  });
};

describe('isAtBottom', () => {
  it('贴着底部时为真', () => {
    expect(isAtBottom({ scrollTop: 800, clientHeight: 200, scrollHeight: 1000 })).toBe(true);
  });

  it('差几像素也算贴着底部（容差内）', () => {
    expect(isAtBottom({ scrollTop: 780, clientHeight: 200, scrollHeight: 1000 })).toBe(true);
  });

  it('往上翻了就不算', () => {
    expect(isAtBottom({ scrollTop: 300, clientHeight: 200, scrollHeight: 1000 })).toBe(false);
  });
});

describe('useAutoScrollToBottom', () => {
  const renderWithHook = (container: HTMLDivElement) => {
    const Harness = ({ content }: { content: string }) => {
      /*
       * 滚动容器是「造」出来的假元素 —— 不能把它当 ref 挂到真实 DOM 上，
       * 否则 React 会把 ref.current 覆盖成真实 div，hook 就操作不到假元素了。
       */
      const ref = { current: container };
      const onScroll = useAutoScrollToBottom(ref, [content]);
      return (
        <div onScroll={onScroll} data-testid='scroller'>
          {content}
        </div>
      );
    };
    return Harness;
  };

  it('贴着底部时，内容一变就滚到底', () => {
    const container = createScrollContainer();
    const Harness = renderWithHook(container);
    const { rerender } = render(<Harness content='第一段' />);

    // 初始在底部（scrollTop 800 + 200 = 1000）
    container.scrollTop = 800;
    act(() => {
      fireEvent.scroll(screen.getByTestId('scroller'));
    });

    rerender(<Harness content='第一段第二段' />);

    // 最大滚动位置 = scrollHeight 1000 - clientHeight 200
    expect(container.scrollTop).toBe(800);
  });

  it('用户往上翻了，就不再自动滚动', () => {
    const container = createScrollContainer();
    const Harness = renderWithHook(container);
    const { rerender } = render(<Harness content='第一段' />);

    // 用户翻到中间
    container.scrollTop = 300;
    act(() => {
      fireEvent.scroll(screen.getByTestId('scroller'));
    });

    rerender(<Harness content='第一段第二段' />);

    expect(container.scrollTop).toBe(300);
  });

  it('用户往上拖了、scroll 事件还没来，就先别把位置拽回去', async () => {
    const container = createScrollContainer();
    const Harness = renderWithHook(container);
    render(<Harness content='第一段' />);

    // 首次渲染已经滚到底（最大值 = scrollHeight 1000 - clientHeight 200）
    expect(container.scrollTop).toBe(800);

    /*
     * 用户往上拖了 —— 浏览器的 scroll 事件要等下一帧才派发，
     * 这一帧里打字机又改了 DOM。不靠 scroll 事件也得让出位置，
     * 否则用户刚拖上去就被拽回底部（手感是「拽不动」）。
     */
    container.scrollTop = 300;

    await act(async () => {
      const line = document.createElement('div');
      line.textContent = '又一行';
      container.appendChild(line);
      await Promise.resolve();
    });

    expect(container.scrollTop).toBe(300);
  });

  it('容器里的 DOM 一变就跟着滚（打字机逐字冒出来时也要跟）', async () => {
    const container = createScrollContainer();
    const Harness = renderWithHook(container);
    render(<Harness content='第一段' />);

    // 贴着底部（scrollTop 800 + clientHeight 200 = scrollHeight 1000）
    container.scrollTop = 800;
    act(() => {
      fireEvent.scroll(screen.getByTestId('scroller'));
    });

    // 模拟打字机：容器里的内容多了一行（不经过 React 渲染）
    await act(async () => {
      container.grow(200);
      const line = document.createElement('div');
      line.textContent = '又一行';
      container.appendChild(line);
      await Promise.resolve();
    });

    expect(container.scrollTop).toBe(1000);
  });
});
