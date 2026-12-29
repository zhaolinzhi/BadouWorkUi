/**
 * @license
 * Copyright 2026 AionUi (aionui.com)
 * SPDX-License-Identifier: Apache-2.0
 */

/**
 * 目录面板的用例 —— 只锁交互契约，视觉靠 standalone 验收（jsdom 没有布局）。
 *
/**
 * 锁五件事：
 *   1. 没有标题时窄条**不渲染**（设计稿要求）；
 *   2. 有标题时窄条出现，点它展开面板并列出条目；
 *   3. 点条目触发滚动回调；
 *   4. 点折叠箭头只折叠，**不**触发滚动；
 *   5. 窄条的文案是 `notesTocTitle`（「目录」），不是 `notesTocToggle`（「展开目录」）。
 *
 * `useNoteOutline` 在这里**整体 mock 掉** —— 它自己的用例在
 * `useNoteOutline.dom.test.ts`，这里只关心「拿到目录后怎么渲染、点了怎么回调」。
 * 不 mock 的话每个用例都得等 MutationObserver 的去抖，测起来又慢又脆。
 *
 * 面板的 `open` 是**受控**的（页面管 `tocOpen`）—— 测「点窄条 → 展开」必须用
 * 下面的 `Harness`（它真的能改 `open`），直接传 `open={false}` + 空 `onOpen`
 * 的话点窄条什么都不会发生。
 */
import { fireEvent, render, screen } from '@testing-library/react';
import React, { useState } from 'react';
import { beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('react-i18next', () => ({
  initReactI18next: { type: '3rdParty' as const, init: () => {} },
  useTranslation: () => ({
    i18n: { language: 'zh-CN' },
    t: (key: string, opts?: Record<string, unknown>) => {
      const fallback = typeof opts?.defaultValue === 'string' ? opts.defaultValue : key;
      return fallback.replace(/\{\{(\w+)\}\}/g, (_m, k: string) => String(opts?.[k] ?? ''));
    },
  }),
}));

const outlineState = vi.hoisted(() => ({
  items: [] as Array<{ id: string; level: number; text: string; element: HTMLElement }>,
  activeIndex: -1,
  collapsedIds: [] as string[],
  /**
   * 「目录读到过没有」—— 真实 hook 里，编辑器没就绪时它是 false，
   * `items` 也是空的。**这两个一起才是完整信息**：只有 `items` 为空时，
   * 分不清「还没读出来」与「真的没标题」。
   */
  ready: true,
}));

const toggleCollapsed = vi.hoisted(() => vi.fn());

vi.mock('../useNoteOutline', () => ({
  useNoteOutline: () => ({
    items: outlineState.items,
    activeIndex: outlineState.activeIndex,
    collapsedIds: outlineState.collapsedIds,
    toggleCollapsed,
    ready: outlineState.ready,
  }),
}));

import NoteTocPanel from '../index';

/**
 * 受控的外壳 —— 面板的 `open` 由**页面**管（`NotesPage` 里的 `tocOpen`），
 * 所以测「点窄条 → 展开」必须有个真的能改 `open` 的父组件。
 */
const Harness: React.FC<{
  initialOpen?: boolean;
  onSelect?: (id: string) => void;
  onClose?: () => void;
}> = ({ initialOpen = false, onSelect, onClose }) => {
  const [open, setOpen] = useState(initialOpen);
  return (
    <NoteTocPanel
      open={open}
      onOpen={() => setOpen(true)}
      onClose={() => {
        setOpen(false);
        onClose?.();
      }}
      getRoot={() => null}
      onSelect={onSelect}
    />
  );
};

/** 造一个假的标题元素（面板只需要引用它来滚动）。 */
const makeHeading = (text: string): HTMLElement => {
  const el = document.createElement('h2');
  el.textContent = text;
  return el;
};

describe('NoteTocPanel', () => {
  beforeEach(() => {
    toggleCollapsed.mockClear();
    outlineState.items = [];
    outlineState.activeIndex = -1;
    outlineState.collapsedIds = [];
    outlineState.ready = true;
  });

  it('没有标题时窄条不渲染，面板也不渲染', () => {
    render(<NoteTocPanel open={false} onOpen={() => {}} onClose={() => {}} getRoot={() => null} />);
    expect(screen.queryByTestId('notes-toc-rail')).toBeNull();
    expect(screen.queryByTestId('notes-toc-panel')).toBeNull();
  });

  it('有标题时窄条出现；点它展开面板并列出条目', () => {
    outlineState.items = [
      { id: 'h-0', level: 1, text: '深圳院', element: makeHeading('深圳院') },
      { id: 'h-1', level: 2, text: '一、整体交流情况', element: makeHeading('一、整体交流情况') },
    ];
    render(<Harness />);

    fireEvent.click(screen.getByTestId('notes-toc-rail'));
    expect(screen.getByTestId('notes-toc-panel')).toBeInTheDocument();
    expect(screen.getByText('深圳院')).toBeInTheDocument();
    expect(screen.getByText('一、整体交流情况')).toBeInTheDocument();
  });

  it('收起态下不渲染面板', () => {
    outlineState.items = [{ id: 'h-0', level: 1, text: '深圳院', element: makeHeading('深圳院') }];
    render(<NoteTocPanel open={false} onOpen={() => {}} onClose={() => {}} getRoot={() => null} />);
    expect(screen.queryByTestId('notes-toc-panel')).toBeNull();
  });

  /*
   * 窄条悬浮在正文左上角，文案与面板标题同词 —— 走 `notesTocTitle`
   * （zh-CN「目录」），**不是** `notesTocToggle`（zh-CN「展开目录」）。
   *
   * 这里 mock 了 react-i18next（`t` 返回 `defaultValue`），所以断言的是英文那串。
   * 标题文本刻意取别的串 —— 否则 `getByText` 分不清是窄条还是面板标题。
   */
  it('窄条文案走 notesTocTitle（Contents），不是 notesTocToggle', () => {
    outlineState.items = [{ id: 'h-0', level: 1, text: '深圳院', element: makeHeading('深圳院') }];
    render(<NoteTocPanel open={false} onOpen={() => {}} onClose={() => {}} getRoot={() => null} />);

    const rail = screen.getByTestId('notes-toc-rail');
    expect(rail).toHaveTextContent('Contents');
    expect(rail.getAttribute('title')).toBe('Contents');
    expect(rail.getAttribute('aria-label')).toBe('Contents');
    expect(rail).not.toHaveTextContent('Show contents');
  });

  it('点条目 → 滚动到那个标题，并回调 onSelect', () => {
    const heading = makeHeading('一、整体交流情况');
    const scrollSpy = vi.spyOn(heading, 'scrollIntoView').mockImplementation(() => {});
    const onSelect = vi.fn();
    outlineState.items = [{ id: 'h-0', level: 1, text: '一、整体交流情况', element: heading }];

    render(<NoteTocPanel open onOpen={() => {}} onClose={() => {}} getRoot={() => null} onSelect={onSelect} />);
    fireEvent.click(screen.getByTestId('notes-toc-item-h-0'));

    expect(scrollSpy).toHaveBeenCalledWith({ behavior: 'smooth', block: 'start' });
    expect(onSelect).toHaveBeenCalledWith('h-0');
    scrollSpy.mockRestore();
  });

  it('点条目 → 那个标题闪一下（加 notes-toc-flash 类）', () => {
    const heading = makeHeading('一、整体交流情况');
    vi.spyOn(heading, 'scrollIntoView').mockImplementation(() => {});
    outlineState.items = [{ id: 'h-0', level: 1, text: '一、整体交流情况', element: heading }];

    render(<NoteTocPanel open onOpen={() => {}} onClose={() => {}} getRoot={() => null} />);
    fireEvent.click(screen.getByTestId('notes-toc-item-h-0'));

    expect(heading.classList.contains('notes-toc-flash')).toBe(true);
  });

  it('有子条目的条目渲染折叠箭头；点箭头只折叠不滚动', () => {
    const heading = makeHeading('一、整体交流情况');
    const scrollSpy = vi.spyOn(heading, 'scrollIntoView').mockImplementation(() => {});
    outlineState.items = [
      { id: 'h-0', level: 1, text: '一、整体交流情况', element: heading },
      { id: 'h-1', level: 2, text: '1.1 已投入的ai创新', element: makeHeading('1.1 已投入的ai创新') },
    ];

    render(<NoteTocPanel open onOpen={() => {}} onClose={() => {}} getRoot={() => null} />);

    const arrow = screen.getByTestId('notes-toc-arrow-h-0');
    expect(arrow).toBeInTheDocument();
    // 无子条目的那条不该有箭头（用 testid 断言，不依赖图标的视觉）。
    expect(screen.queryByTestId('notes-toc-arrow-h-1')).toBeNull();

    fireEvent.click(arrow);
    expect(toggleCollapsed).toHaveBeenCalledWith('h-0');
    expect(scrollSpy).not.toHaveBeenCalled();
    scrollSpy.mockRestore();
  });

  it('点关闭按钮回调 onClose', () => {
    outlineState.items = [{ id: 'h-0', level: 1, text: '深圳院', element: makeHeading('深圳院') }];
    const onClose = vi.fn();
    render(<NoteTocPanel open onClose={onClose} onOpen={() => {}} getRoot={() => null} />);
    fireEvent.click(screen.getByTestId('notes-toc-close'));
    expect(onClose).toHaveBeenCalled();
  });

  it('折叠的条目：子条目不渲染，父条目还在', () => {
    outlineState.items = [
      { id: 'h-0', level: 1, text: '一、整体交流情况', element: makeHeading('一、整体交流情况') },
      { id: 'h-1', level: 2, text: '1.1 已投入的ai创新', element: makeHeading('1.1 已投入的ai创新') },
    ];
    outlineState.collapsedIds = ['h-0'];

    render(<NoteTocPanel open onOpen={() => {}} onClose={() => {}} getRoot={() => null} />);

    expect(screen.getByText('一、整体交流情况')).toBeInTheDocument();
    expect(screen.queryByText('1.1 已投入的ai创新')).toBeNull();
  });

  it('当前章节藏在折叠项下面时，高亮它的可见祖先', () => {
    outlineState.items = [
      { id: 'h-0', level: 1, text: '一、整体交流情况', element: makeHeading('一、整体交流情况') },
      { id: 'h-1', level: 2, text: '1.1 已投入的ai创新', element: makeHeading('1.1 已投入的ai创新') },
    ];
    outlineState.collapsedIds = ['h-0'];
    outlineState.activeIndex = 1; // 当前章节是被藏起来的那条

    render(<NoteTocPanel open onOpen={() => {}} onClose={() => {}} getRoot={() => null} />);

    // 祖先那条要有高亮标记。
    const ancestor = screen.getByTestId('notes-toc-item-h-0');
    expect(ancestor.getAttribute('data-active')).toBe('true');
    // 被藏起来的那条没有高亮（它根本没渲染）。
    expect(screen.queryByTestId('notes-toc-item-h-1')).toBeNull();
  });

  it('展开中标题被删空 → 回调 onClose（页面据此把展开态也收掉）', () => {
    const onClose = vi.fn();
    outlineState.items = [];
    render(<NoteTocPanel open onOpen={() => {}} onClose={onClose} getRoot={() => null} />);

    expect(onClose).toHaveBeenCalled();
    expect(screen.queryByTestId('notes-toc-panel')).toBeNull();
  });

  /*
   * **回归用例**：目录组件是按形态分别挂载的（窄条一个实例、面板一个实例），
   * 面板实例每次展开都是全新挂载 —— 它刚挂载那一刻目录**必然是空的**
   * （`useNoteOutline` 的 state 初始为空，要等 effect 挂上 observer 才读到）。
   *
   * 少了 `ready` 这个门槛，「刚挂载时的空」会被当成「标题被删空」→
   * 面板刚展开就自己收掉 → **点窄条毫无反应**。
   */
  it('目录还没读出来（ready=false）→ 不回调 onClose，面板先渲染出框架', () => {
    const onClose = vi.fn();
    outlineState.items = [];
    outlineState.ready = false;
    render(<NoteTocPanel open onOpen={() => {}} onClose={onClose} getRoot={() => null} />);

    expect(onClose).not.toHaveBeenCalled();
    expect(screen.getByTestId('notes-toc-panel')).toBeInTheDocument();
  });
});
