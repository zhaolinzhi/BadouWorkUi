/**
 * @license
 * Copyright 2026 AionUi (aionui.com)
 * SPDX-License-Identifier: Apache-2.0
 *
 * 思考折叠面板的交互（展开/折叠 + 计时）。
 */
import { act, renderHook } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { useThinkingPanel } from '../hooks/useThinkingPanel';

describe('useThinkingPanel', () => {
  beforeEach(() => {
    vi.useFakeTimers();
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it('生成中默认展开，结束后自动折叠', () => {
    vi.setSystemTime(new Date('2026-05-26T09:00:00.000Z'));
    const { result, rerender } = renderHook(({ active }) => useThinkingPanel({ active }), {
      initialProps: { active: true },
    });

    expect(result.current.expanded).toBe(true);

    rerender({ active: false });
    expect(result.current.expanded).toBe(false);
  });

  it('点标题在展开/折叠之间切换', () => {
    vi.setSystemTime(new Date('2026-05-26T09:00:00.000Z'));
    const { result } = renderHook(() => useThinkingPanel({ active: true }));

    act(() => {
      result.current.toggle();
    });
    expect(result.current.expanded).toBe(false);

    act(() => {
      result.current.toggle();
    });
    expect(result.current.expanded).toBe(true);
  });

  it('每秒递增已用秒数', () => {
    vi.setSystemTime(new Date('2026-05-26T09:00:00.000Z'));
    const { result } = renderHook(() => useThinkingPanel({ active: true }));

    expect(result.current.elapsedSeconds).toBe(0);

    act(() => {
      vi.advanceTimersByTime(3000);
    });
    expect(result.current.elapsedSeconds).toBe(3);
  });

  it('给了 startedAt 就从那一刻算起（跨挂载保持同一基准）', () => {
    const startedAt = new Date('2026-05-26T08:59:55.000Z').getTime();
    vi.setSystemTime(new Date('2026-05-26T09:00:00.000Z'));
    const { result } = renderHook(() => useThinkingPanel({ active: true, startedAt }));

    expect(result.current.elapsedSeconds).toBe(5);
  });

  it('结束后计时停住', () => {
    vi.setSystemTime(new Date('2026-05-26T09:00:00.000Z'));
    const { result, rerender } = renderHook(({ active }) => useThinkingPanel({ active }), {
      initialProps: { active: true },
    });

    act(() => {
      vi.advanceTimersByTime(2000);
    });
    expect(result.current.elapsedSeconds).toBe(2);

    rerender({ active: false });
    act(() => {
      vi.advanceTimersByTime(5000);
    });
    expect(result.current.elapsedSeconds).toBe(2);
  });
});
