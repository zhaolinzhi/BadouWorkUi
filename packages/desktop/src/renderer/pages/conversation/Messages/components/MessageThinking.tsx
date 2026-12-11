/**
 * @license
 * Copyright 2025 AionUi (aionui.com)
 * SPDX-License-Identifier: Apache-2.0
 *
 * 消息流里的思考块。
 *
 * 交互（展开/折叠 + 计时 + 生成中跟随滚动）与结构都在共享层
 * `@aionui/ui` 的 `AiThinkingBlock` —— 与 KB 微应用的「问知识库」共用一份。
 * 这一层只负责主应用特有的外观（气泡、缩进、配色）。
 */

import type { IMessageThinking } from '@/common/chat/chatLib';
import { AiThinkingBlock } from '@aionui/ui';
import React from 'react';
import { useTranslation } from 'react-i18next';
import styles from './MessageThinking.module.css';

const MessageThinking: React.FC<{ message: IMessageThinking }> = ({ message }) => {
  const { t } = useTranslation();

  const isDone = message.content.status === 'done';
  const duration = message.content.duration ?? (message.content as { duration_ms?: number }).duration_ms;

  const formatDuration = (ms: number): string => {
    const seconds = Math.floor(ms / 1000);
    const sUnit = t('common.unit.second_short', { defaultValue: 's' });
    const mUnit = t('common.unit.minute_short', { defaultValue: 'm' });
    if (seconds < 60) return `${seconds}${sUnit}`;
    const minutes = Math.floor(seconds / 60);
    const remaining = seconds % 60;
    return `${minutes}${mUnit} ${remaining}${sUnit}`;
  };

  /*
   * 计时起点用**消息创建时间** —— 消息流里思考块会被反复挂载（滚动、虚拟化），
   * 拿挂载时刻当起点每次都会归零。
   *
   * 结束后显示的是**后端给的思考耗时**（`duration`，毫秒精度），不是共享层
   * 自己数的墙钟秒数 —— 两者不是一回事，所以用 `doneSummary` 传整段文案，
   * 不走共享层的「标签 · Ns」拼接（那会把耗时显示两遍）。
   */
  return (
    <AiThinkingBlock
      text={message.content.content}
      active={!isDone}
      startedAt={message.created_at}
      className={styles.container}
      activeLabel={message.content.subject || t('conversation.thinking.label', { defaultValue: 'Thinking...' })}
      doneSummary={`${t('conversation.thinking.complete', { defaultValue: 'Thought complete' })} · ${formatDuration(duration || 0)}`}
    />
  );
};

export default MessageThinking;
