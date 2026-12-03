/**
 * @license
 * Copyright 2026 AionUi (aionui.com)
 * SPDX-License-Identifier: Apache-2.0
 *
 * 思考过程的折叠面板。
 *
 * 交互（展开/折叠 + 计时 + 生成中跟随滚动）来自 `useThinkingPanel`，
 * 这个组件只负责把它渲染成「标题条 + 可折叠正文」。
 *
 * **文案由调用方传入** —— 共享层不自带面向用户的文案。
 */

import { Button, Spin } from '@arco-design/web-react';
import React from 'react';

import { useThinkingPanel } from '../hooks/useThinkingPanel';

export type AiThinkingBlockProps = {
  /** 思考正文（增量拼接的结果）。 */
  text: string;
  /** 是否还在生成思考。 */
  active: boolean;
  /** 生成中的标签文案（如「思考中」）—— 不传则只显示计时。 */
  activeLabel?: string;
  /** 生成结束后的标签文案（如「思考完成」）—— 不传则只显示计时。 */
  doneLabel?: string;
  /**
   * 生成结束后的**完整**标题文案 —— 传了就整段用它，不再拼 `标签 · Ns`。
   *
   * 消息流里的思考块结束后要显示的是**后端给的思考耗时**（毫秒精度），
   * 不是组件自己数的墙钟秒数 —— 两者不是一回事，所以由调用方给整段文案。
   */
  doneSummary?: string;
  /** 计时起点（epoch 毫秒）—— 消息流里传消息创建时间，避免重挂载归零。 */
  startedAt?: number;
  /** 附加 className。 */
  className?: string;
};

export const AiThinkingBlock: React.FC<AiThinkingBlockProps> = ({
  text,
  active,
  activeLabel,
  doneLabel,
  doneSummary,
  startedAt,
  className,
}) => {
  const { expanded, toggle, elapsedSeconds, bodyRef } = useThinkingPanel({ active, startedAt, content: text });

  const label = active ? activeLabel : doneLabel;
  // 结束后用调用方给的整段文案（可能带毫秒精度的耗时），否则退回「标签 · Ns」。
  const summary =
    !active && doneSummary ? doneSummary : label ? `${label} · ${elapsedSeconds}s` : `${Math.max(elapsedSeconds, 0)}s`;

  // 还没收到任何思考内容时不渲染面板（避免空折叠条）。
  if (!text && !active) return null;

  return (
    <div className={className} data-testid='ai-thinking'>
      <Button
        type='text'
        className='ai-thinking-header'
        onClick={toggle}
        aria-expanded={expanded}
        data-testid='ai-thinking-toggle'
      >
        <span className='ai-thinking-icon'>{active ? <Spin size={12} /> : null}</span>
        <span className='ai-thinking-summary'>{summary}</span>
      </Button>
      <div
        ref={bodyRef}
        className='ai-thinking-body'
        data-expanded={expanded ? 'true' : 'false'}
        data-testid='ai-thinking-body'
      >
        {text}
      </div>
    </div>
  );
};

export default AiThinkingBlock;
