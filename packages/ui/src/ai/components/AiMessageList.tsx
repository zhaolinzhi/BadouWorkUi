/**
 * @license
 * Copyright 2026 AionUi (aionui.com)
 * SPDX-License-Identifier: Apache-2.0
 *
 * 消息列表容器 —— 滚动 + 按类型分发。
 *
 * **不认任何消息语义**：具体类型渲染什么由调用方通过 `renderers` 传进来。
 * desktop 传全套（含工具卡 / 权限卡 / plan），KB 只传 `text` + `thinking`，
 * 没传的 type 自动跳过。
 *
 * 滚动策略来自 `useAutoScroll` —— 与 desktop 的消息流、KB 的问答流同一份实现。
 */

import React, { useMemo } from 'react';

import { useAutoScroll } from '../hooks/useAutoScroll';
import type { AutoScrollMessage } from '../hooks/useAutoScroll';
import type { AiMessageRenderers } from '../types';

/** 「回到底部」按钮的插槽入参 —— 按钮本身由调用方渲染。 */
export type AiMessageListScrollButtonParams = {
  /** 点击 —— 滚到底部。 */
  onClick: () => void;
  /** 当前是否应该显示（用户翻离底部时才显示）。 */
  visible: boolean;
};

export type AiMessageListProps = {
  /** 消息数组 —— 共享层只读 `type` 与 `id`。 */
  messages: Array<AutoScrollMessage & { type?: string }>;
  /** 类型 → 渲染器。 */
  renderers: AiMessageRenderers;
  /** 空列表时显示的内容。 */
  emptySlot?: React.ReactNode;
  className?: string;
  /**
   * 「回到底部」按钮 —— 传了就渲染。
   *
   * 共享层不带按钮的文案与图标（文案由调用方用 i18n 算好），所以做成插槽。
   */
  renderScrollButton?: (params: AiMessageListScrollButtonParams) => React.ReactNode;
};

export const AiMessageList: React.FC<AiMessageListProps> = ({
  messages,
  renderers,
  emptySlot,
  className,
  renderScrollButton,
}) => {
  const items = useMemo(() => {
    const rendered: React.ReactNode[] = [];

    messages.forEach((message, index) => {
      const type = message.type;
      if (!type) return;

      const renderer = renderers[type];
      if (!renderer) return;

      /*
       * 类型逃生：`AiMessageRenderers` 的索引签名是 `(message: never) => ReactNode`
       * —— 直接调用会因为参数类型是 `never` 而报错。这里把渲染器当成
       * 「接受任意消息」的函数来调用：真正的类型检查由调用方在
       * `renderers` 里定义时完成。
       */
      const render = renderer as (m: unknown) => React.ReactNode;
      rendered.push(<React.Fragment key={message.id ?? index}>{render(message)}</React.Fragment>);
    });

    return rendered;
  }, [messages, renderers]);

  const {
    handleScrollerRef,
    handleContentRef,
    handleScroll,
    handleWheel,
    handlePointerDown,
    showScrollButton,
    scrollToBottom,
  } = useAutoScroll({ messages, itemCount: items.length });

  if (messages.length === 0 && emptySlot) {
    return <div className={className}>{emptySlot}</div>;
  }

  return (
    <div className={className}>
      <div
        ref={handleScrollerRef}
        onScroll={handleScroll}
        onWheel={handleWheel}
        onPointerDown={handlePointerDown}
        data-testid='ai-message-list-scroller'
      >
        <div ref={handleContentRef} data-testid='ai-message-list-content'>
          {items}
        </div>
      </div>
      {renderScrollButton
        ? renderScrollButton({
            onClick: () => scrollToBottom('smooth'),
            visible: showScrollButton,
          })
        : null}
    </div>
  );
};

export default AiMessageList;
