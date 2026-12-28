/**
 * @license
 * Copyright 2026 AionUi (aionui.com)
 * SPDX-License-Identifier: Apache-2.0
 */

/**
 * `useNoteOutline` 的用例 —— 三个真实坑的回归：
 *
 * 1. 编辑器异步就绪（挂载瞬间取不到根节点）；
 * 2. 逐键打字触发大量 mutation，但目录内容没变时**不能**换掉 state 引用
 *    （换了 React 就重渲染整棵树，箭头会抖）；
 * 3. 折叠集合里的孤儿 id 要在重算后清掉；
 * 4. 切到别的编辑模式后根节点被隐藏 —— 目录必须清空（残留的标题已不是用户在看的东西）；
 * 5. undo / 外部 setValue 会**整体重建**标题 DOM —— 层级与文本都不变，但 `element`
 *    换了新节点，目录必须跟着更新（否则点目录项滚的是游离节点）。
 *
 * 这里不 mock `MutationObserver` —— jsdom 原生支持，用真实派发路径更接近线上行为。
 */
import { act, renderHook, waitFor } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';
import { useNoteOutline } from '../useNoteOutline';

/**
 * 等 observer / 轮询的等待上限。
 *
 * 目录的更新链路是「DOM 变化 → MutationObserver → **200ms 去抖** → 重算」，
 * 加上编辑器就绪要轮询（200ms 一跳），所以单次更新**天然**要几百毫秒。
 * `waitFor` 的默认上限是 1s —— 本机 CPU 一忙（并行跑别的测试、开着别的
 * vite dev server）就够呛，重算晚了点就判失败。
 *
 * 给足余量：断言的是「最终有没有更新」，不是「多快更新」。
 */
const WAIT_TIMEOUT_MS = 5000;

/**
 * 单个用例自身的上限 —— 显式给，别指望 vitest 的默认值。
 *
 * vitest 的 `testTimeout` 本地默认 10s、CI 30s，而一条用例里**串着多个**
 * `waitFor`（每个各自最多 5s）。串三个的用例在并行压满时可能撞上 vitest 那个
 * 上限 —— 那样失败的不是断言，而是「Test timed out」，排查起来更费劲。
 * 显式给一个够宽的上限，失败就一定是真正的断言失败。
 */
const TEST_TIMEOUT_MS = 30000;

/** 造一个已就绪的编辑区，内容是一段 HTML。 */
const mountEditor = (html: string): HTMLElement => {
  const root = document.createElement('pre');
  root.className = 'vditor-reset';
  root.innerHTML = html;
  document.body.appendChild(root);
  return root;
};

// 每个用例各自挂一个编辑区 —— 不清掉的话下一个用例的 `getRoot` 会同时
// 命中前一个用例留下的标题。
afterEach(() => {
  document.body.innerHTML = '';
});

describe('useNoteOutline', () => {
  it('根节点还没就绪时给出空目录', () => {
    const { result } = renderHook(() => useNoteOutline({ getRoot: () => null }));
    expect(result.current.items).toEqual([]);
    expect(result.current.activeIndex).toBe(-1);
    /*
     * `ready=false` —— 「还没读出来」与「真的没标题」必须分得开：
     * 消费方（目录面板）拿它当「标题被删空 → 收起面板」的门槛，
     * 少了它，面板刚挂载（目录必然是空的）就会自己收掉。
     */
    expect(result.current.ready).toBe(false);
  });

  it(
    '根节点就绪后读到目录，并在 DOM 变化后自动重算',
    async () => {
      let root: HTMLElement | null = null;
      const { result } = renderHook(() => useNoteOutline({ getRoot: () => root }));

      // 先给一个空根节点 —— 轮询拿到后挂上 observer。
      root = mountEditor('<h1>一</h1>');
      await waitFor(() => expect(result.current.items.map((i) => i.text)).toEqual(['一']), {
        timeout: WAIT_TIMEOUT_MS,
      });
      // 读到过了 —— `ready` 置真（哪怕一条标题都没有，那也是「真的没标题」）。
      expect(result.current.ready).toBe(true);

      // 往 DOM 里加一个标题 —— 不重新渲染，靠 observer 感知。
      act(() => {
        const h2 = document.createElement('h2');
        h2.textContent = '二';
        root!.appendChild(h2);
      });

      await waitFor(() => expect(result.current.items.map((i) => i.text)).toEqual(['一', '二']), {
        timeout: WAIT_TIMEOUT_MS,
      });
    },
    TEST_TIMEOUT_MS
  );

  it(
    'DOM 变了但标题内容没变 —— 不换 state 引用（避免目录重渲染抖动）',
    async () => {
      const root = mountEditor('<h1>一</h1>');
      const { result } = renderHook(() => useNoteOutline({ getRoot: () => root }));
      await waitFor(() => expect(result.current.items).toHaveLength(1), { timeout: WAIT_TIMEOUT_MS });

      const before = result.current.items;

      // 改一个**非标题**的段落 —— mutation 发生了，目录内容没变。
      act(() => {
        const p = document.createElement('p');
        p.textContent = '正文';
        root.appendChild(p);
      });

      // 给 observer 与去抖一点时间跑完。
      await act(async () => {
        await new Promise((resolve) => setTimeout(resolve, 300));
      });

      // 必须是**同一个数组引用** —— 换了引用 React 就会重渲染整棵树。
      expect(result.current.items).toBe(before);
    },
    TEST_TIMEOUT_MS
  );

  it(
    '标题 DOM 被整树重建（层级与文本都没变）→ element 引用跟着更新',
    async () => {
      const root = mountEditor('<h1>一</h1><h2>二</h2>');
      const { result } = renderHook(() => useNoteOutline({ getRoot: () => root }));
      await waitFor(() => expect(result.current.items).toHaveLength(2), { timeout: WAIT_TIMEOUT_MS });

      const before = result.current.items[0]!.element;
      expect(before.textContent).toBe('一');

      /*
       * 整树重建 —— Vditor 的 undo/redo 与外部 setValue 都走这条路
       * （`innerHTML = ...`），重建后 `level`/`text` 可以完全一样，但节点已经换了。
       * 序列化再赋值回去，jsdom 会销毁并重建所有子节点，正好复刻这个效果。
       */
      const serialized = root.innerHTML;
      act(() => {
        root.innerHTML = serialized;
      });

      await waitFor(() => expect(result.current.items[0]!.element).not.toBe(before), { timeout: WAIT_TIMEOUT_MS });
      // 更新后指向的必须是**当前在 DOM 里**的那个标题 —— 点目录项才滚得动。
      expect(result.current.items[0]!.element).toBe(root.querySelector('h1'));
      expect(result.current.items.map((i) => i.text)).toEqual(['一', '二']);
    },
    TEST_TIMEOUT_MS
  );

  it(
    '逐键打字（改文本节点、不重建标题节点）→ 不换 state 引用',
    async () => {
      const root = mountEditor('<h1>一</h1><p>正文</p>');
      const { result } = renderHook(() => useNoteOutline({ getRoot: () => root }));
      await waitFor(() => expect(result.current.items).toHaveLength(1), { timeout: WAIT_TIMEOUT_MS });

      const before = result.current.items;
      const headingBefore = before[0]!.element;
      const paragraph = root.querySelector('p')!;
      const textNode = paragraph.firstChild!;

      // 打字时 Vditor 只改文本节点的内容 —— 标题元素本身不动，目录内容也没变。
      act(() => {
        textNode.textContent = '正文变了';
      });

      await act(async () => {
        await new Promise((resolve) => setTimeout(resolve, 300));
      });

      // 同一个数组引用、同一个标题元素引用 —— 目录没有为打字重渲染。
      expect(result.current.items).toBe(before);
      expect(result.current.items[0]!.element).toBe(headingBefore);
    },
    TEST_TIMEOUT_MS
  );

  it(
    '滚动时更新当前章节下标',
    async () => {
      const root = mountEditor('<h1>一</h1><h2>二</h2>');
      const { result } = renderHook(() => useNoteOutline({ getRoot: () => root }));
      await waitFor(() => expect(result.current.items).toHaveLength(2), { timeout: WAIT_TIMEOUT_MS });

      const items = result.current.items;
      // jsdom 的 getBoundingClientRect 恒为 0 —— 打桩让第一个标题越过容器顶部。
      const rect = (top: number) =>
        ({ top, bottom: top + 20, left: 0, right: 100, width: 100, height: 20, x: 0, y: top }) as DOMRect;
      root.getBoundingClientRect = () => rect(0);
      items[0]!.element.getBoundingClientRect = () => rect(-50);
      items[1]!.element.getBoundingClientRect = () => rect(400);

      act(() => {
        root.dispatchEvent(new Event('scroll'));
      });

      await waitFor(() => expect(result.current.activeIndex).toBe(0), { timeout: WAIT_TIMEOUT_MS });
    },
    TEST_TIMEOUT_MS
  );

  it(
    '折叠集合里的孤儿 id 被清掉',
    async () => {
      const root = mountEditor('<h1>一</h1><h2>二</h2>');
      const { result } = renderHook(() => useNoteOutline({ getRoot: () => root, collapsedIds: ['h-99'] }));
      await waitFor(() => expect(result.current.items).toHaveLength(2), { timeout: WAIT_TIMEOUT_MS });

      // 'h-99' 不存在于目录里 —— hook 不该把它留在生效的集合里。
      expect(result.current.collapsedIds).toEqual([]);
    },
    TEST_TIMEOUT_MS
  );

  it(
    '根节点被隐藏（display: none）→ 目录清空、activeIndex 归 -1',
    async () => {
      const root = mountEditor('<h1>一</h1><h2>二</h2>');
      const { result } = renderHook(() => useNoteOutline({ getRoot: () => root }));
      await waitFor(() => expect(result.current.items).toHaveLength(2), { timeout: WAIT_TIMEOUT_MS });

      // Vditor 切编辑模式（wysiwyg → sv / ir）只是把编辑区藏起来，节点不重建。
      // 隐藏节点的 getBoundingClientRect 全是 0 —— 不清空的话「当前章节」
      // 会被错判成最后一条。
      act(() => {
        root.style.display = 'none';
      });

      await waitFor(() => expect(result.current.items).toEqual([]), { timeout: WAIT_TIMEOUT_MS });
      await waitFor(() => expect(result.current.activeIndex).toBe(-1), { timeout: WAIT_TIMEOUT_MS });
    },
    TEST_TIMEOUT_MS
  );

  it(
    '根节点恢复显示 → 目录重新读到标题',
    async () => {
      const root = mountEditor('<h1>一</h1>');
      const { result } = renderHook(() => useNoteOutline({ getRoot: () => root }));
      await waitFor(() => expect(result.current.items).toHaveLength(1), { timeout: WAIT_TIMEOUT_MS });

      act(() => {
        root.style.display = 'none';
      });
      await waitFor(() => expect(result.current.items).toEqual([]), { timeout: WAIT_TIMEOUT_MS });

      act(() => {
        root.style.display = '';
      });
      await waitFor(() => expect(result.current.items.map((i) => i.text)).toEqual(['一']), {
        timeout: WAIT_TIMEOUT_MS,
      });
    },
    TEST_TIMEOUT_MS
  );

  it(
    '被隐藏的是父元素（Vditor 真实形状）→ 目录同样清空',
    async () => {
      // Vditor 的 `.vditor-reset` 外面套着 `div.vditor-wysiwyg`，切编辑模式隐藏的是
      // **外层 div**（`EditMode.ts`：`element.parentElement.style.display = 'none'`）。
      // attributes 监听不沿 subtree 上溯 —— 父元素的 style 变化必须被单独看到。
      const wrapper = document.createElement('div');
      wrapper.className = 'vditor-wysiwyg';
      const root = document.createElement('pre');
      root.className = 'vditor-reset';
      root.innerHTML = '<h1>一</h1><h2>二</h2>';
      wrapper.appendChild(root);
      document.body.appendChild(wrapper);

      const { result } = renderHook(() => useNoteOutline({ getRoot: () => root }));
      await waitFor(() => expect(result.current.items).toHaveLength(2), { timeout: WAIT_TIMEOUT_MS });

      act(() => {
        wrapper.style.display = 'none';
      });

      await waitFor(() => expect(result.current.items).toEqual([]), { timeout: WAIT_TIMEOUT_MS });
      expect(result.current.activeIndex).toBe(-1);
    },
    TEST_TIMEOUT_MS
  );
});
