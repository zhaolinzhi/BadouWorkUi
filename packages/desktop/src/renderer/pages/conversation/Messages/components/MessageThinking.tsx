/**
 * @license
 * Copyright 2025 AionUi (aionui.com)
 * SPDX-License-Identifier: Apache-2.0
 */

import type { IMessageThinking } from '@/common/chat/chatLib';
import { useThinkingPanel } from '@aionui/ui';
import { Spin } from '@arco-design/web-react';
import { Brain, Right } from '@icon-park/react';
import React from 'react';
import { useTranslation } from 'react-i18next';
import styles from './MessageThinking.module.css';

const MessageThinking: React.FC<{ message: IMessageThinking }> = ({ message }) => {
  const { t } = useTranslation();

  const formatDuration = (ms: number): string => {
    const seconds = Math.floor(ms / 1000);
    const sUnit = t('common.unit.second_short', { defaultValue: 's' });
    const mUnit = t('common.unit.minute_short', { defaultValue: 'm' });

    if (seconds < 60) return `${seconds}${sUnit}`;
    const minutes = Math.floor(seconds / 60);
    const remaining = seconds % 60;
    return `${minutes}${mUnit} ${remaining}${sUnit}`;
  };

  const formatElapsedTime = (seconds: number): string => {
    const sUnit = t('common.unit.second_short', { defaultValue: 's' });
    const mUnit = t('common.unit.minute_short', { defaultValue: 'm' });

    if (seconds < 60) return `${seconds}${sUnit}`;
    const minutes = Math.floor(seconds / 60);
    const remaining = seconds % 60;
    return `${minutes}${mUnit} ${remaining}${sUnit}`;
  };

  const isDone = message.content.status === 'done';
  const duration = message.content.duration ?? (message.content as { duration_ms?: number }).duration_ms;

  /*
   * 展开/折叠 + 计时 + 生成中跟随滚动来自共享层 `@aionui/ui` 的
   * `useThinkingPanel`；这一块的外观（气泡、缩进、配色）是会话消息流自己的，
   * 留在本组件的 CSS Module 里。
   *
   * 计时起点用**消息创建时间** —— 消息流里思考块会被反复挂载（滚动、虚拟化），
   * 拿挂载时刻当起点每次都会归零。
   */
  const { expanded, toggle, elapsedSeconds, bodyRef } = useThinkingPanel({
    active: !isDone,
    startedAt: message.created_at,
    content: message.content.content,
  });

  const summaryText = isDone
    ? `${t('conversation.thinking.complete', { defaultValue: 'Thought complete' })} · ${formatDuration(duration || 0)}`
    : `${message.content.subject || t('conversation.thinking.label', { defaultValue: 'Thinking...' })} · ${formatElapsedTime(elapsedSeconds)}`;

  return (
    <div className={styles.container}>
      <div className={styles.header} onClick={toggle}>
        <span className={styles.headerIcon}>{!isDone ? <Spin size={12} /> : <Brain theme='outline' size='14' />}</span>
        <span className={styles.summary}>{summaryText}</span>
        <Right theme='outline' size='12' className={`${styles.arrow} ${expanded ? styles.arrowExpanded : ''}`} />
      </div>
      <div ref={bodyRef} className={`${styles.body} ${expanded ? '' : styles.collapsed}`}>
        {message.content.content}
      </div>
    </div>
  );
};

export default MessageThinking;
