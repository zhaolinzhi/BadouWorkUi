/**
 * @license
 * Copyright 2026 AionUi (aionui.com)
 * SPDX-License-Identifier: Apache-2.0
 *
 * 「思考过程」折叠面板的交互逻辑。
 *
 * 生成中展开、实时计时；生成结束自动折叠，可以再点开看全文。
 *
 * 为什么抽的是 hook 而不是组件
 * =============================
 * 主应用的会话消息流与知识库的问答面板**长得不一样**（前者是消息流里的一小块，
 * 后者是一张带边框的卡片），样式归各自的应用管。共享层只统一**行为**：
 * 展开/折叠、计时、生成中跟随内容滚到底。样式各写各的，行为一份。
 *
 * 纯 React hook —— 不依赖 DOM 布局、不依赖任何后端，三个 AI 模块共用。
 */

import { useCallback, useEffect, useRef, useState } from 'react';

import { useElapsedSeconds } from './useElapsedSeconds';

export type UseThinkingPanelOptions = {
  /** 是否仍在生成 —— 决定初始展开态与结束时的自动折叠。 */
  active: boolean;
  /**
   * 计时起点（epoch 毫秒）。
   *
   * 消息流里的思考块要按**消息创建时间**算，不然组件重挂载（滚动、虚拟化）会
   * 每次归零；独立面板不传，用「本次生成开始的时刻」。
   */
  startedAt?: number;
  /**
   * 思考正文 —— 只作为「内容变了」的信号。
   *
   * 跟随滚动要在正文每次增长时触发，所以这里需要一个能反映内容变化的依赖。
   */
  content?: string;
};

export type UseThinkingPanelResult = {
  /** 是否展开。 */
  expanded: boolean;
  /** 切换展开/折叠。 */
  toggle: () => void;
  /** 已用秒数（向下取整）—— 怎么显示由调用方决定。 */
  elapsedSeconds: number;
  /**
   * 正文容器 ref。
   *
   * 调用方把它挂到正文容器上，生成中内容变高时本 hook 会把容器滚到底 ——
   * 思考正文是逐字冒出来的，不跟就会「字在长、视线停在上面」。
   */
  bodyRef: React.RefObject<HTMLDivElement | null>;
};

export function useThinkingPanel({ active, startedAt, content }: UseThinkingPanelOptions): UseThinkingPanelResult {
  // 生成中默认展开看过程；结束后自动折叠。
  const [expanded, setExpanded] = useState(active);
  const bodyRef = useRef<HTMLDivElement>(null);

  const elapsedSeconds = useElapsedSeconds({ active, startedAt });

  useEffect(() => {
    setExpanded(active);
  }, [active]);

  // 生成中且展开时，跟随思考内容自动滚到底。
  useEffect(() => {
    if (active && expanded && bodyRef.current) {
      bodyRef.current.scrollTop = bodyRef.current.scrollHeight;
    }
  }, [content, active, expanded]);

  const toggle = useCallback(() => setExpanded((v) => !v), []);

  return { expanded, toggle, elapsedSeconds, bodyRef };
}

export default useThinkingPanel;
