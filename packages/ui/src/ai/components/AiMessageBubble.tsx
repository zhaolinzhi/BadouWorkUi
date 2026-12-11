/**
 * @license
 * Copyright 2026 AionUi (aionui.com)
 * SPDX-License-Identifier: Apache-2.0
 *
 * 一条会话消息的渲染。
 *
 * 主应用会话消息流与 KB 微应用「问知识库」共用这一份 —— 两边只是外面套的
 * 版式不同（气泡形状、间距、头像），内部结构一致：
 *
 *   用户消息 → 原文气泡
 *   AI 消息  → 思考块（可选）+ 正文（打字机 + Markdown）
 *
 * **样式类名由调用方通过 CSS Module 覆写** —— 共享层只给语义 class，
 * 不带任何视觉样式。
 */

import React from 'react';

import { AiMarkdown } from '../markdown';
import { useTypewriter } from '../hooks/useTypewriter';
import { AiThinkingBlock } from './AiThinkingBlock';

export type AiMessageBubbleProps = {
  /** 消息角色。 */
  role: 'user' | 'assistant';
  /** 正文。 */
  content: string;
  /** 思考过程 —— 有值才渲染思考块。 */
  thinking?: string;
  /** 思考是否仍在进行。 */
  thinkingActive?: boolean;
  /** 已收到正文但连接中断 —— 界面据此提示「连接中断」。 */
  interrupted?: boolean;
  /** 是否还在流式生成中（决定打字机是否工作）。 */
  streaming?: boolean;
  /** 生成中的思考标签文案（如「思考中」）。 */
  thinkingActiveLabel: string;
  /** 思考完成的标签文案（如「思考完成」）。 */
  thinkingDoneLabel: string;
  /** 附加 className。 */
  className?: string;
  /** 正文容器的 className。 */
  contentClassName?: string;
  /** 中断提示的文案 —— 不传则不渲染中断标记。 */
  interruptedLabel?: string;
};

export const AiMessageBubble: React.FC<AiMessageBubbleProps> = ({
  role,
  content,
  thinking,
  thinkingActive,
  interrupted,
  streaming,
  thinkingActiveLabel,
  thinkingDoneLabel,
  className,
  contentClassName,
  interruptedLabel,
}) => {
  // 打字机只在流式生成中工作；生成结束一次性给完。
  const visible = useTypewriter(content, Boolean(streaming));

  if (role === 'user') {
    return (
      <div className={className} data-testid='ai-bubble-user'>
        {content}
      </div>
    );
  }

  return (
    <div className={className} data-testid='ai-bubble-assistant'>
      {thinking ? (
        <AiThinkingBlock
          text={thinking}
          active={Boolean(thinkingActive)}
          activeLabel={thinkingActiveLabel}
          doneLabel={thinkingDoneLabel}
        />
      ) : null}
      {content ? (
        <div className={contentClassName}>
          <AiMarkdown>{visible}</AiMarkdown>
        </div>
      ) : null}
      {interrupted && interruptedLabel ? (
        <div className='ai-bubble-interrupted' data-testid='ai-bubble-interrupted'>
          {interruptedLabel}
        </div>
      ) : null}
    </div>
  );
};

export default AiMessageBubble;
