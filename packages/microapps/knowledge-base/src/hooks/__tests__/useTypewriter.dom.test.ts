/**
 * @license
 * Copyright 2026 AionUi (aionui.com)
 * SPDX-License-Identifier: Apache-2.0
 *
 * 打字机效果 hook。
 *
 * 用真实定时器 + `waitFor` 驱动（不用假定时器 —— 假定时器会把 React 19 的
 * 调度也接管掉，`renderHook` 的首次渲染不会提交，`result.current` 一直是 null）。
 *
 * 断言用较长的文本：短文本在第一次断言前就可能蹦完了，看不出「逐字」这件事。
 */
import { renderHook, waitFor } from '@testing-library/react';
import { describe, expect, it } from 'vitest';

const { useTypewriter } = await import('../useTypewriter');

/** 一段足够长的文本 —— 逐字揭示要花几秒，中间态稳定可见。 */
const LONG_TEXT = '这是一段用来验证打字机效果的较长回答文本。'.repeat(3);

describe('useTypewriter', () => {
  it('流式中逐字揭示，不是一次性给完', async () => {
    const { result } = renderHook(() => useTypewriter(LONG_TEXT, true));

    // 刚开始一个字都还没蹦出来
    expect(result.current).toBe('');

    // 揭示了一部分，但远没完
    await waitFor(() => expect(result.current.length).toBeGreaterThan(0));
    expect(result.current.length).toBeLessThan(LONG_TEXT.length);

    // 还在继续蹦
    const firstLength = result.current.length;
    await waitFor(() => expect(result.current.length).toBeGreaterThan(firstLength));
  });

  it('非流式时直接返回全文（不等动画）', () => {
    const { result } = renderHook(() => useTypewriter('已经生成完了', false));
    expect(result.current).toBe('已经生成完了');
  });

  it('流式结束后剩余的字一次性给完', async () => {
    const { result, rerender } = renderHook(({ text, active }) => useTypewriter(text, active), {
      initialProps: { text: LONG_TEXT, active: true },
    });

    await waitFor(() => expect(result.current.length).toBeGreaterThan(0));
    expect(result.current.length).toBeLessThan(LONG_TEXT.length);

    // 生成结束 —— 剩下的字立刻补齐
    rerender({ text: LONG_TEXT, active: false });
    expect(result.current).toBe(LONG_TEXT);
  });

  it('文本被整体替换（重新生成）时从头揭示', async () => {
    const { result, rerender } = renderHook(({ text }) => useTypewriter(text, true), {
      initialProps: { text: '旧回答' },
    });

    await waitFor(() => expect(result.current).toBe('旧回答'));

    // 重新生成 —— 换成另一段更长的文本
    rerender({ text: '新的回答内容' });
    expect(result.current).toBe('');

    await waitFor(() => expect(result.current).toBe('新的回答内容'));
  });
});
