/**
 * @license
 * Copyright 2026 AionUi (aionui.com)
 * SPDX-License-Identifier: Apache-2.0
 *
 * 「思考了 N 秒」的计时。
 *
 * 两个 AI 模块的计时起点不一样，要的语义却是同一件事，所以抽成一个 hook：
 *
 * - **给了 `startedAt`**（如消息的创建时间）：从那一刻起算，组件重挂载也接着算 ——
 *   思考面板在消息流里会被反复挂载，拿「挂载时刻」当起点会每次归零。
 * - **不给 `startedAt`**：从 `active` 变成 true 的那一刻起算，生成结束就停住。
 *
 * 返回的是**整数秒** —— 怎么显示（`5s` / `1 分 5 秒`）由调用方决定，共享层不带文案。
 */

import { useEffect, useState } from 'react';

export type UseElapsedSecondsOptions = {
  /** 是否仍在生成。false 时停止计时，数值停在最后一拍。 */
  active: boolean;
  /** 计时起点（epoch 毫秒）。不传则用 `active` 变 true 的时刻。 */
  startedAt?: number;
};

/** 从起点到现在的秒数，向下取整，不出现负数。 */
const secondsSince = (startedAt: number): number => Math.max(0, Math.floor((Date.now() - startedAt) / 1000));

export function useElapsedSeconds({ active, startedAt }: UseElapsedSecondsOptions): number {
  const [elapsed, setElapsed] = useState(() => (active && startedAt !== undefined ? secondsSince(startedAt) : 0));

  useEffect(() => {
    if (!active) return;

    /*
     * 起点：给了 `startedAt` 就用它（跨挂载保持同一基准）；没给就用此刻 ——
     * effect 只在 active 变 true 时重跑，所以新一轮生成自然从 0 开始。
     */
    const base = startedAt ?? Date.now();
    const tick = (): void => setElapsed(secondsSince(base));
    tick();

    const timer = setInterval(tick, 1000);
    return () => clearInterval(timer);
  }, [active, startedAt]);

  return elapsed;
}

export default useElapsedSeconds;
